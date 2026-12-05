// routes/professor.routes.js
const express = require("express");
const router = express.Router();
const Professor = require("../models/Professor");
const mongoose = require("mongoose");
const { hashPasswordIfNeeded } = require("../utils/passwordHash");

// ===== ADDED FOR ATTENDANCE SYSTEM =====
const { protect, authorize } = require("../middleware/auth.middleware");
const Subject = require("../models/Subject");
const Attendance = require("../models/Attendance");
const Student = require("../models/Student");
const Semester = require("../models/Semester");
// =======================================

// ➕ CREATE PROFESSOR
router.post("/", async (req, res) => {
  try {
    console.log("📝 Creating professor with data:", req.body);
    
    const { name, email, contactNumber, password, department, coursesTaught, qualification, experience, specialization, joiningDate } = req.body;
    
    // Validate required fields
    if (!name || !email || !contactNumber || !password || !department) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: name, email, contactNumber, password, department"
      });
    }

    // Check if professor already exists
    const existingProfessor = await Professor.findOne({ 
      $or: [{ email }, { contactNumber }] 
    });
    
    if (existingProfessor) {
      return res.status(400).json({
        success: false,
        message: "Professor with this email or contact number already exists"
      });
    }

    // Validate department ObjectId
    if (!mongoose.Types.ObjectId.isValid(department)) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID format"
      });
    }

    // NEW LOGIC: Ensure subjects are assigned to only ONE professor
    if (coursesTaught) {
      const coursesArray = Array.isArray(coursesTaught) ? coursesTaught : [coursesTaught];
      
      if (coursesArray.length > 0) {
        console.log("Creating professor, checking subject conflicts for:", coursesArray);
        const alreadyAssigned = await Professor.findOne({
          coursesTaught: { $in: coursesArray }
        }).populate('coursesTaught');

        if (alreadyAssigned) {
          console.log(`Conflict found with Prof. ${alreadyAssigned.name}`);
          const conflictSubjects = alreadyAssigned.coursesTaught.filter(s => s && coursesArray.includes(s._id.toString()));
          const subjectNames = conflictSubjects.map(s => s.name).join(', ');
          return res.status(400).json({
            success: false,
            message: `Cannot assign subjects. The following subjects are already assigned to Prof. ${alreadyAssigned.name}: ${subjectNames}`
          });
        }
      }
    }

    // Create professor
    const professor = await Professor.create({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      contactNumber: contactNumber.trim(),
      password: password,
      department,
      coursesTaught: coursesTaught || [],
      qualification: qualification || "",
      experience: experience ? parseInt(experience) : 0,
      specialization: specialization || "",
      joiningDate: joiningDate || new Date(),
      isActive: true
    });

    const populatedProfessor = await Professor.findById(professor._id)
      .populate('department', 'name code')
      .populate('coursesTaught', 'name code');

    res.status(201).json({
      success: true,
      data: populatedProfessor,
      message: "Professor created successfully"
    });
    
  } catch (err) {
    console.error("❌ Error creating professor:", err);
    
    if (err.code === 11000) {
      const field = Object.keys(err.keyPattern)[0];
      return res.status(400).json({
        success: false,
        message: `${field} already exists. Please use a different ${field}.`
      });
    }
    
    res.status(500).json({
      success: false,
      message: err.message || "Error creating professor"
    });
  }
});

// 📥 GET ALL PROFESSORS (with filters)
router.get("/", protect, async (req, res) => {
  try {
    const { department, search, page = 1, limit = 10 } = req.query;
    
    let query = {};
    
    // RBAC: If Normal Admin, force their department.
    if (req.userRole === 'admin' && req.user.role === 'DepartmentAdmin') {
      query.department = req.user.department;
    } else if (department && mongoose.Types.ObjectId.isValid(department)) {
      query.department = department;
    }
    
    if (search && search.trim()) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { contactNumber: { $regex: search, $options: 'i' } }
      ];
    }
    
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const [professors, total] = await Promise.all([
      Professor.find(query)
        .populate('department', 'name code')
        .populate('coursesTaught', 'name code')
        .select('-password')
        .skip(skip)
        .limit(parseInt(limit))
        .sort({ createdAt: -1 }),
      Professor.countDocuments(query)
    ]);
    
    res.json({
      success: true,
      data: professors,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total,
        pages: Math.ceil(total / parseInt(limit))
      }
    });
  } catch (err) {
    console.error("Error fetching professors:", err);
    res.status(500).json({
      success: false,
      message: err.message
    });
  }
});

// 📥 GET PROFESSOR BY ID
router.get("/:id", async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid professor ID"
      });
    }
    
    const professor = await Professor.findById(req.params.id)
      .populate('department', 'name code')
      .populate('coursesTaught', 'name code')
      .select('-password');
    
    if (!professor) {
      return res.status(404).json({
        success: false,
        message: "Professor not found"
      });
    }
    
    res.json({
      success: true,
      data: professor
    });
  } catch (err) {
    console.error("Error fetching professor:", err);
    res.status(500).json({
      success: false,
      message: err.message
    });
  }
});

// ✏️ UPDATE PROFESSOR - FIXED: Don't require password for updates
router.put("/:id", async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid professor ID"
      });
    }
    
    const { name, email, contactNumber, department, coursesTaught, qualification, experience, specialization, joiningDate, isActive, password } = req.body;
    
    // Build update object with only provided fields
    const updateData = {};
    
    if (name !== undefined) updateData.name = name.trim();
    if (email !== undefined) updateData.email = email.trim().toLowerCase();
    if (contactNumber !== undefined) updateData.contactNumber = contactNumber.trim();
    if (department !== undefined) updateData.department = department;
    if (coursesTaught !== undefined) updateData.coursesTaught = coursesTaught;
    if (qualification !== undefined) updateData.qualification = qualification;
    if (experience !== undefined) updateData.experience = parseInt(experience) || 0;
    if (specialization !== undefined) updateData.specialization = specialization;
    if (joiningDate !== undefined) updateData.joiningDate = joiningDate;
    if (isActive !== undefined) updateData.isActive = isActive;
    
    // Only update password if provided (not empty), and hash explicitly since findByIdAndUpdate skips pre('save')
    if (password && String(password).trim() !== '') {
      const rawPassword = String(password);
      if (rawPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: "Password must be at least 6 characters"
        });
      }
      updateData.password = await hashPasswordIfNeeded(rawPassword);
    }

    // NEW LOGIC: Ensure subjects are assigned to only ONE professor
    if (coursesTaught) {
      // Ensure it's an array
      const coursesArray = Array.isArray(coursesTaught) ? coursesTaught : [coursesTaught];
      
      if (coursesArray.length > 0) {
        console.log("Checking subject conflicts for courses:", coursesArray);
        const alreadyAssigned = await Professor.findOne({
          _id: { $ne: req.params.id }, // Ignore THIS professor
          coursesTaught: { $in: coursesArray }
        }).populate('coursesTaught');

        if (alreadyAssigned) {
          console.log(`Conflict found with Prof. ${alreadyAssigned.name}`);
          // Find which specific subjects caused the conflict
          const conflictSubjects = alreadyAssigned.coursesTaught.filter(s => s && coursesArray.includes(s._id.toString()));
          const subjectNames = conflictSubjects.map(s => s.name).join(', ');
          return res.status(400).json({
            success: false,
            message: `Cannot assign subjects. The following subjects are already assigned to Prof. ${alreadyAssigned.name}: ${subjectNames}`
          });
        }
      }
    }
    
    console.log("Updating professor ID:", req.params.id);
    
    const professor = await Professor.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    )
      .populate('department', 'name code')
      .populate('coursesTaught', 'name code')
      .select('-password');
    
    if (!professor) {
      return res.status(404).json({
        success: false,
        message: "Professor not found"
      });
    }
    
    res.json({
      success: true,
      data: professor,
      message: "Professor updated successfully"
    });
  } catch (err) {
    console.error("Error updating professor:", err);
    
    if (err.code === 11000) {
      const field = Object.keys(err.keyPattern)[0];
      return res.status(400).json({
        success: false,
        message: `${field} already exists. Please use a different ${field}.`
      });
    }
    
    res.status(500).json({
      success: false,
      message: err.message || "Error updating professor"
    });
  }
});

// 🗑️ DELETE PROFESSOR
router.delete("/:id", async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid professor ID"
      });
    }
    
    const professor = await Professor.findByIdAndDelete(req.params.id);
    
    if (!professor) {
      return res.status(404).json({
        success: false,
        message: "Professor not found"
      });
    }
    
    res.json({
      success: true,
      message: "Professor deleted successfully"
    });
  } catch (err) {
    console.error("Error deleting professor:", err);
    res.status(500).json({
      success: false,
      message: err.message
    });
  }
});

// 👤 GET PROFESSOR PROFILE BY EMAIL
router.get('/profile/:email', async (req, res) => {
  try {
    const { email } = req.params;
    console.log('🔍 BACKEND: Fetching professor with email:', email);
    
    const professor = await Professor.findOne({ email })
      .select('-password')
      .populate('department', 'name code description')
      .populate({
        path: 'coursesTaught',
        populate: { path: 'semester', select: 'semesterName' }   // 👈 populate semester inside subjects
      });
    
    if (!professor) {
      return res.status(404).json({
        success: false,
        message: 'Professor not found'
      });
    }
    
    res.json({
      success: true,
      data: professor
    });
    
  } catch (error) {
    console.error('❌ BACKEND: Profile API error:', error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});

// ========== UPDATED ROUTES =========

// POST mark attendance for a specific subject on a given date
router.post('/attendance/mark', protect, authorize('professor'), async (req, res) => {
  try {
    const { subjectId, date, attendance, timeSlot, division } = req.body;
    if (!subjectId || !date || !attendance || !attendance.length || !timeSlot || !division) {
      return res.status(400).json({ success: false, message: 'Missing required fields (including timeSlot and division)' });
    }
    const professor = await Professor.findById(req.user._id);
    if (!professor.coursesTaught.includes(subjectId)) {
      return res.status(403).json({ success: false, message: 'Not authorized for this subject' });
    }
    
    // Strict Date Validation: Only allow TODAY
    const now = new Date();
    const utcTodayStr = now.toISOString().split('T')[0];
    const istTodayStr = new Date(now.getTime() + 5.5 * 60 * 60 * 1000).toISOString().split('T')[0];
    if (date !== istTodayStr && date !== utcTodayStr) {
      return res.status(400).json({ success: false, message: 'Attendance can only be marked for today.' });
    }
    
    const dateStr = date;

    // Check if THIS PROFESSOR already marked attendance at this timeslot on this date (they can't be in two places!)
    const professorConflict = await Attendance.findOne({ recordedBy: req.user._id, date: dateStr, timeSlot: timeSlot });
    // It's a conflict IF it's for a different subject OR a different division!
    if (professorConflict && (professorConflict.subject.toString() !== subjectId || professorConflict.division !== division)) {
      return res.status(409).json({
        success: false,
        message: `Conflict: You already have a lecture scheduled at ${timeSlot} on ${dateStr} for another subject/division.`
      });
    }

    // Check if attendance already exists for THIS subject + division + timeSlot on this date
    const existing = await Attendance.findOne({ subject: subjectId, date: dateStr, timeSlot: timeSlot, division: division });
    if (existing) {
      return res.status(409).json({
        success: false,
        alreadyMarked: true,
        message: `Attendance for Division ${division} at ${timeSlot} on ${dateStr} has already been marked.`
      });
    }

    // Check if THESE STUDENTS are already attending ANOTHER subject at the same time!
    const studentIds = attendance.map(entry => entry.studentId);
    const studentConflict = await Attendance.findOne({
      date: dateStr,
      timeSlot: timeSlot,
      student: { $in: studentIds }
    }).populate('subject', 'name');

    if (studentConflict) {
      return res.status(409).json({
        success: false,
        message: `Conflict: Division ${division} students already have a class for ${studentConflict.subject?.name || 'another subject'} at ${timeSlot} on ${dateStr}.`
      });
    }

    const operations = attendance.map(entry => ({
      updateOne: {
        filter: { date: dateStr, subject: subjectId, timeSlot: timeSlot, student: entry.studentId },
        update: { $set: { status: entry.status, division: division, recordedBy: req.user._id } },
        upsert: true,
      },
    }));
    await Attendance.bulkWrite(operations);
    res.json({ success: true, message: 'Attendance saved successfully' });
  } catch (error) {
    console.error('Error saving attendance:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET attendance statistics for a semester in a given month/year
router.get('/attendance/statistics', protect, authorize('professor'), async (req, res) => {
  try {
    const { semesterId, year, month } = req.query;
    if (!semesterId || !year || !month) {
      return res.status(400).json({ success: false, message: 'Missing required parameters' });
    }
    const professorId = req.user._id;
    const startDate = new Date(year, month - 1, 1);
    const endDate = new Date(year, month, 0, 23, 59, 59);
    // Get the semester document to find its number
    const semesterDoc = await Semester.findById(semesterId);
    if (!semesterDoc) {
      return res.json({ success: true, data: { totalSessions: 0, students: [] } });
    }
    const match = semesterDoc.semesterName.match(/\d+/);
    if (!match) return res.json({ success: true, data: { totalSessions: 0, students: [] } });
    const semNum = parseInt(match[0]);

    // Get subjects taught by professor in this semester (by number)
    const professor = await Professor.findById(professorId).populate('coursesTaught');
    const subjects = professor.coursesTaught.filter(s => s.semester === semNum);
    const subjectIds = subjects.map(s => s._id);
    if (subjectIds.length === 0) {
      return res.json({ success: true, data: { totalSessions: 0, students: [] } });
    }

    // Total sessions: distinct (date, subject) where attendance exists
    const sessions = await Attendance.aggregate([
      { $match: { subject: { $in: subjectIds }, date: { $gte: startDate, $lte: endDate } } },
      { $group: { _id: { date: '$date', subject: '$subject' } } },
      { $group: { _id: null, totalSessions: { $sum: 1 } } },
    ]);
    const totalSessions = sessions.length > 0 ? sessions[0].totalSessions : 0;

    // Get unique departments from the subjects
    const departments = [...new Set(subjects.map(s => s.department.toString()))];
    // Get all students in those departments and the given semester
    const students = await Student.find({
      department: { $in: departments },
      semesterID: semesterId,
    }).select('name enrollmentNum email');

    // Count present days per student
    const attendanceStats = await Attendance.aggregate([
      { $match: { subject: { $in: subjectIds }, date: { $gte: startDate, $lte: endDate }, status: 'present' } },
      { $group: { _id: '$student', attended: { $sum: 1 } } },
    ]);
    const statsMap = new Map();
    attendanceStats.forEach(stat => {
      statsMap.set(stat._id.toString(), stat.attended);
    });

    const studentStats = students.map(student => ({
      _id: student._id,
      name: student.name,
      enrollmentNum: student.enrollmentNum,
      email: student.email,
      attended: statsMap.get(student._id.toString()) || 0,
      percentage: totalSessions === 0 ? 0 : ((statsMap.get(student._id.toString()) || 0) / totalSessions) * 100,
    }));
    res.json({
      success: true,
      data: { totalSessions, students: studentStats },
    });
  } catch (error) {
    console.error('Error fetching statistics:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/attendance/subjects/:subjectId/students', protect, authorize('professor'), async (req, res) => {
  try {
    const { subjectId } = req.params;
    const subject = await Subject.findById(subjectId).populate('department semester');
    if (!subject) {
      return res.status(404).json({ success: false, message: 'Subject not found' });
    }
    // Verify professor teaches this subject
    const professor = await Professor.findById(req.user._id);
    if (!professor.coursesTaught.includes(subjectId)) {
      return res.status(403).json({ success: false, message: 'Not authorized for this subject' });
    }
    // Use the semester ObjectId directly (since Subject model stores semester as ObjectId)
    const semesterId = subject.semester?._id || subject.semester;
    if (!semesterId) {
      return res.json({ success: true, data: [] });
    }
    const { division } = req.query;
    const query = {
      department: subject.department._id,
      semesterID: semesterId,
      isActive: true, // Only show active students!
    };
    
    // Existing students might not have a division field in DB yet.
    // If asking for 'A', include those without a division.
    if (division === 'A') {
      query.$or = [{ division: 'A' }, { division: { $exists: false } }, { division: null }];
    } else if (division) {
      query.division = division;
    }

    const students = await Student.find(query).select('name enrollmentNum email division');
    res.json({ success: true, data: students });
  } catch (error) {
    console.error('Error fetching students:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});


router.get('/attendance/subject/:subjectId/date/:date', protect, authorize('professor'), async (req, res) => {
  try {
    const { subjectId, date } = req.params;
    const subject = await Subject.findById(subjectId).populate('department semester');
    if (!subject) {
      return res.status(404).json({ success: false, message: 'Subject not found' });
    }

    // Verify professor teaches this subject
    const professor = await Professor.findById(req.user._id);
    if (!professor.coursesTaught.includes(subjectId)) {
      return res.status(403).json({ success: false, message: 'Not authorized for this subject' });
    }

    // Get all active students in the subject's department and semester
    const students = await Student.find({
      department: subject.department._id,
      semesterID: subject.semester._id,
      isActive: true,
    }).select('name enrollmentNum email');

    // Fetch attendance records for this subject and date
    const attendanceRecords = await Attendance.find({
      subject: subjectId,
      date: date,
      student: { $in: students.map(s => s._id) }
    });

    // Determine if a session exists for this date
    const hasSession = attendanceRecords.length > 0;

    // Map status to each student (default 'absent' only if session exists)
    const attendanceMap = new Map();
    attendanceRecords.forEach(rec => {
      attendanceMap.set(rec.student.toString(), rec.status);
    });

    const result = students.map(student => ({
      _id: student._id,
      name: student.name,
      enrollmentNum: student.enrollmentNum,
      status: attendanceMap.get(student._id.toString()) || 'absent'
    }));

    // Return both data and the session flag
    res.json({
      success: true,
      data: result,
      hasSession: hasSession
    });
  } catch (error) {
    console.error('Error fetching attendance:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET overall attendance percentage per student for a specific subject
router.get('/attendance/subject/:subjectId/percentage', protect, authorize('professor'), async (req, res) => {
  try {
    const { subjectId } = req.params;

    // Verify professor teaches this subject
    const professor = await Professor.findById(req.user._id);
    if (!professor.coursesTaught.map(id => id.toString()).includes(subjectId)) {
      return res.status(403).json({ success: false, message: 'Not authorized for this subject' });
    }

    const subjectObjectId = new mongoose.Types.ObjectId(subjectId);

    // Count distinct (date, timeSlot) lectures held per division for this subject
    const sessionsByDivisionAgg = await Attendance.aggregate([
      { $match: { subject: subjectObjectId } },
      {
        $group: {
          _id: {
            division: { $ifNull: ['$division', 'A'] },
            date: '$date',
            timeSlot: { $ifNull: ['$timeSlot', '09:00 - 10:00'] }
          }
        }
      },
      { $group: { _id: '$_id.division', total: { $sum: 1 } } }
    ]);

    if (sessionsByDivisionAgg.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const totalByDivision = new Map(
      sessionsByDivisionAgg.map((row) => [row._id, row.total])
    );

    // Count present lectures per (student, division) so multi-lecture days score out of each division's sessions
    const presentAgg = await Attendance.aggregate([
      { $match: { subject: subjectObjectId, status: 'present' } },
      {
        $group: {
          _id: {
            student: '$student',
            division: { $ifNull: ['$division', 'A'] }
          },
          presentCount: { $sum: 1 }
        }
      }
    ]);

    const studentMap = new Map();
    presentAgg.forEach((item) => {
      const sid = item._id.student.toString();
      const divTotal = totalByDivision.get(item._id.division) || 0;
      const entry = studentMap.get(sid) || { present: 0, total: 0 };
      entry.present += item.presentCount;
      entry.total += divTotal;
      studentMap.set(sid, entry);
    });

    const result = Array.from(studentMap.entries()).map(([studentId, counts]) => ({
      studentId,
      percentage: counts.total > 0 ? Math.min(100, Math.round((counts.present / counts.total) * 100)) : 0
    }));

    res.json({ success: true, data: result });
  } catch (error) {
    console.error('Error fetching attendance percentage:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// NEW: GET all subjects taught by the professor (for direct subject listing)
router.get('/attendance/subjects', protect, authorize('professor'), async (req, res) => {
  try {
    const professorId = req.user._id;
    const professor = await Professor.findById(professorId).populate({
      path: 'coursesTaught',
      populate: { path: 'department semester', select: 'name code semesterName' }
    });
    if (!professor) {
      return res.status(404).json({ success: false, message: 'Professor not found' });
    }
    res.json({ success: true, data: professor.coursesTaught });
  } catch (error) {
    console.error('Error fetching subjects:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET attendance report for a subject over a date range (fromDate to toDate)
router.get('/attendance/subject/:subjectId/range', protect, authorize('professor'), async (req, res) => {
  try {
    const { subjectId } = req.params;
    const { fromDate, toDate, division } = req.query;
    if (!fromDate || !toDate) {
      return res.status(400).json({ success: false, message: 'fromDate and toDate are required' });
    }

    const subject = await Subject.findById(subjectId).populate('department semester');
    if (!subject) {
      return res.status(404).json({ success: false, message: 'Subject not found' });
    }

    // Verify professor teaches this subject
    const professor = await Professor.findById(req.user._id);
    if (!professor.coursesTaught.map(id => id.toString()).includes(subjectId)) {
      return res.status(403).json({ success: false, message: 'Not authorized for this subject' });
    }

    // Build query for students
    const studentQuery = {
      department: subject.department._id,
      semesterID: subject.semester._id,
      isActive: true,
    };
    if (division && division !== 'All') {
      studentQuery.division = division;
    }

    // Get all active students in the subject's department and semester (and optionally division)
    const students = await Student.find(studentQuery).select('name enrollmentNum email division');

    const subjectObjectId = new mongoose.Types.ObjectId(subjectId);
    const matchQuery = { subject: subjectObjectId, date: { $gte: fromDate, $lte: toDate } };
    if (division && division !== 'All') {
      matchQuery.division = division;
    }

    // Total distinct (date, timeSlot) lecture sessions in this range for this subject
    const sessionSlotsAgg = await Attendance.aggregate([
      { $match: matchQuery },
      {
        $group: {
          _id: {
            date: '$date',
            timeSlot: { $ifNull: ['$timeSlot', '09:00 - 10:00'] }
          }
        }
      },
      { $sort: { '_id.date': 1, '_id.timeSlot': 1 } }
    ]);
    const totalSessions = sessionSlotsAgg.length;

    if (totalSessions === 0) {
      return res.json({ success: true, totalSessions: 0, data: [] });
    }

    // Also compute distinct lectures per division when division === 'All'
    const sessionsByDivisionMap = new Map();
    if (!division || division === 'All') {
      const divSlotsAgg = await Attendance.aggregate([
        { $match: matchQuery },
        {
          $group: {
            _id: {
              division: { $ifNull: ['$division', 'A'] },
              date: '$date',
              timeSlot: { $ifNull: ['$timeSlot', '09:00 - 10:00'] }
            }
          }
        },
        { $group: { _id: '$_id.division', total: { $sum: 1 } } }
      ]);
      divSlotsAgg.forEach((row) => {
        sessionsByDivisionMap.set(row._id, row.total);
      });
    }

    // Count present lectures per student in this range
    const presentMatch = {
      subject: subjectObjectId,
      date: { $gte: fromDate, $lte: toDate },
      status: 'present',
      student: { $in: students.map(s => s._id) }
    };
    if (division && division !== 'All') {
      presentMatch.division = division;
    }

    const presentAgg = await Attendance.aggregate([
      { $match: presentMatch },
      { $group: { _id: '$student', presentCount: { $sum: 1 } } }
    ]);

    const presentMap = new Map();
    presentAgg.forEach(item => { presentMap.set(item._id.toString(), item.presentCount); });

    const result = students.map(student => {
      const presentCount = presentMap.get(student._id.toString()) || 0;
      const denom = (division && division !== 'All')
        ? totalSessions
        : (sessionsByDivisionMap.get(student.division || 'A') || totalSessions);
      return {
        _id: student._id,
        name: student.name,
        enrollmentNum: student.enrollmentNum,
        presentCount,
        percentage: denom > 0 ? Math.min(100, Math.round((presentCount / denom) * 100)) : 0
      };
    });

    res.json({ success: true, totalSessions, data: result });
  } catch (error) {
    console.error('Error fetching range report:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT edit a single student's attendance for a specific subject and date
router.put('/attendance/edit', protect, authorize('professor'), async (req, res) => {
  try {
    const { subjectId, studentId, date, status, timeSlot } = req.body;
    if (!subjectId || !studentId || !date || !status) {
      return res.status(400).json({ success: false, message: 'Missing required fields' });
    }
    if (!['present', 'absent'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be present or absent' });
    }

    // Verify professor teaches this subject
    const professor = await Professor.findById(req.user._id);
    if (!professor.coursesTaught.map(id => id.toString()).includes(subjectId)) {
      return res.status(403).json({ success: false, message: 'Not authorized for this subject' });
    }

    const query = { subject: subjectId, student: studentId, date };
    if (timeSlot) query.timeSlot = timeSlot;

    const updated = await Attendance.findOneAndUpdate(
      query,
      { $set: { status, recordedBy: req.user._id } },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Attendance record not found for this student on this date' });
    }

    res.json({ success: true, message: 'Attendance updated successfully', data: updated });
  } catch (error) {
    console.error('Error editing attendance:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;