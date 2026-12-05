// routes/student.routes.js
const { protect, authorize } = require('../middleware/auth.middleware');
const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const Student = require("../models/Student");
const Semester = require("../models/Semester");
const Subject = require('../models/Subject');
const Attendance = require('../models/Attendance');
const Department = require("../models/Department");

// GET student profile by enrollment number
router.get('/student/profile/:enrollmentNum', async (req, res) => {
  try {
    const { enrollmentNum } = req.params;
    
    console.log('🔍 Fetching profile for enrollment:', enrollmentNum);
    
    // Student find karo aur semester populate karo
    const student = await Student.findOne({ enrollmentNum: enrollmentNum })
      .select('-password')  
      .populate({
        path: 'semesterID',
        model: Semester,
        select: 'semesterName academicYear isActive'
      })
        .populate({
      path: 'department',
      model: 'Department',           // or require the Department model
      select: 'name code'             // only fetch what you need
    });
      
    if (!student) {
      return res.status(404).json({
        success: false,
        message: 'Student not found'
      });
    }
    
    // Student data ko object mein convert karo
    const studentData = student.toObject();
    
    // Semester data ko format karo
    if (studentData.semesterID) {
      // Populated data hai to
      studentData.semesterName = studentData.semesterID.semesterName;
      studentData.academicYear = studentData.semesterID.academicYear;
      studentData.currentSemester = studentData.semesterID.semesterName;  
      
    } else {
      studentData.currentSemester = 'Not Assigned';
      studentData.semesterName = 'Not Assigned';
    }
    
    console.log(' Student found:', {
      name: studentData.name,
      enrollment: studentData.enrollmentNum,
      semester: studentData.currentSemester
    });
    
    res.json({
      success: true,
      data: studentData
    });
    
  } catch (error) {
    console.error('❌ Profile API error:', error);
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
});

// GET student attendance summary
// router.get('/student/attendance', protect, authorize('student'), async (req, res) => {
//   try {
//     const studentId = req.user._id;
//     const student = await Student.findById(studentId).populate('department semesterID');
//     if (!student) {
//       return res.status(404).json({ success: false, message: 'Student not found' });
//     }

//     // Get all subjects for the student's department and semester
//     const subjects = await Subject.find({
//       department: student.department._id,
//       semester: student.semesterID._id,
//       isActive: true
//     }).select('name code');

//     // Calculate attendance per subject
//     const subjectStats = await Promise.all(subjects.map(async (subject) => {
//       const totalSessions = await Attendance.distinct('date', { subject: subject._id }).then(dates => dates.length);
//       const attended = await Attendance.countDocuments({ subject: subject._id, student: studentId, status: 'present' });
//       return {
//         subject: subject.name,
//         code: subject.code,
//         totalSessions,
//         attended,
//         percentage: totalSessions === 0 ? 0 : (attended / totalSessions) * 100
//       };
//     }));

//     // Overall attendance (across all subjects)
//     const allSessions = await Attendance.aggregate([
//       { $match: { student: studentId } },
//       { $group: { _id: { date: '$date', subject: '$subject' } } },
//       { $count: 'total' }
//     ]);
//     const totalSessionsAll = allSessions.length ? allSessions[0].total : 0;
//     const attendedAll = await Attendance.countDocuments({ student: studentId, status: 'present' });
//     const overallPercentage = totalSessionsAll === 0 ? 0 : (attendedAll / totalSessionsAll) * 100;

//     res.json({
//       success: true,
//       data: {
//         subjects: subjectStats,
//         overall: {
//           totalSessions: totalSessionsAll,
//           attended: attendedAll,
//           percentage: overallPercentage
//         }
//       }
//     });
//   } catch (error) {
//     console.error('Error fetching student attendance:', error);
//     res.status(500).json({ success: false, message: error.message });
//   }
// });

const buildDivisionFilter = (division) => {
  const div = division || 'A';
  return div === 'A'
    ? { $or: [{ division: 'A' }, { division: { $exists: false } }, { division: null }] }
    : { division: div };
};

router.get('/student/attendance', protect, authorize('student'), async (req, res) => {
  try {
    const studentId = req.user._id;
    const student = await Student.findById(studentId)
      .select('department semesterID division')
      .lean();

    if (!student) {
      return res.status(404).json({ success: false, message: 'Student not found' });
    }

    const divisionFilter = buildDivisionFilter(student.division);

    // 1. Get all subjects for the student's current semester and department
    const subjects = await Subject.find({
      department: student.department,
      semester: student.semesterID,
      isActive: true
    }).select('name code').lean();

    const subjectIds = subjects.map(s => s._id);

    // 2. Compute attendance across all subjects in 2 batched aggregations instead of 2N queries
    const sessionCountMap = new Map();
    const presentCountMap = new Map();

    if (subjectIds.length > 0) {
      const [sessionSlotsAgg, presentAgg] = await Promise.all([
        Attendance.aggregate([
          { $match: { subject: { $in: subjectIds }, ...divisionFilter } },
          {
            $group: {
              _id: {
                subject: '$subject',
                date: '$date',
                timeSlot: { $ifNull: ['$timeSlot', '09:00 - 10:00'] }
              }
            }
          },
          { $group: { _id: '$_id.subject', total: { $sum: 1 } } }
        ]),
        Attendance.aggregate([
          { $match: { student: studentId, subject: { $in: subjectIds }, status: 'present' } },
          { $group: { _id: '$subject', present: { $sum: 1 } } }
        ])
      ]);

      sessionSlotsAgg.forEach((row) => {
        sessionCountMap.set(row._id.toString(), row.total);
      });
      presentAgg.forEach((row) => {
        presentCountMap.set(row._id.toString(), row.present);
      });
    }

    const subjectStats = subjects.map((subject) => {
      const sid = subject._id.toString();
      const totalSessions = sessionCountMap.get(sid) || 0;
      const attended = presentCountMap.get(sid) || 0;

      return {
        _id: subject._id,
        subject: subject.name,
        code: subject.code,
        totalSessions,
        attended,
        percentage: totalSessions === 0 ? 0 : Math.min(100, (attended / totalSessions) * 100)
      };
    });

    // 3. Overall attendance – consistent sum across current semester subjects
    const totalSessionsAll = subjectStats.reduce((sum, s) => sum + s.totalSessions, 0);
    const attendedAll = subjectStats.reduce((sum, s) => sum + s.attended, 0);

    const overallPercentage = totalSessionsAll === 0 ? 0 : Math.min(100, (attendedAll / totalSessionsAll) * 100);

    res.json({
      success: true,
      data: {
        subjects: subjectStats,
        overall: {
          totalSessions: totalSessionsAll,
          attended: attendedAll,
          percentage: overallPercentage
        }
      }
    });
  } catch (error) {
    console.error('Error fetching student attendance:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET lecture-by-lecture attendance for a student in a specific subject
router.get('/student/attendance/subject/:subjectId/detail', protect, authorize('student'), async (req, res) => {
  try {
    const studentId = req.user._id;
    const { subjectId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(subjectId)) {
      return res.status(400).json({ success: false, message: 'Invalid subject ID' });
    }

    const student = await Student.findById(studentId).select('division');
    const divisionFilter = buildDivisionFilter(student?.division);
    const subjectObjectId = new mongoose.Types.ObjectId(subjectId);

    // Fetch all attendance records for this student in this subject
    const records = await Attendance.find({
      subject: subjectObjectId,
      student: studentId,
    }).select('date timeSlot status').sort({ date: 1, timeSlot: 1 });

    // Also get all distinct (date, timeSlot) lectures held in student's division
    const allSessionSlotsAgg = await Attendance.aggregate([
      { $match: { subject: subjectObjectId, ...divisionFilter } },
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

    const slotMap = new Map();
    allSessionSlotsAgg.forEach((slot) => {
      const key = `${slot._id.date}__${slot._id.timeSlot}`;
      slotMap.set(key, {
        date: slot._id.date,
        timeSlot: slot._id.timeSlot,
        status: 'absent',
      });
    });

    records.forEach((r) => {
      const slot = r.timeSlot || '09:00 - 10:00';
      const key = `${r.date}__${slot}`;
      slotMap.set(key, {
        date: r.date,
        timeSlot: slot,
        status: r.status,
      });
    });

    const detail = Array.from(slotMap.values()).sort((a, b) => (
      a.date.localeCompare(b.date) || a.timeSlot.localeCompare(b.timeSlot)
    ));

    res.json({ success: true, data: detail });
  } catch (error) {
    console.error('Error fetching subject detail:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;