const bcrypt = require('bcryptjs');

const BCRYPT_HASH_REGEX = /^\$2[aby]\$\d{2}\$/;

/**
 * Hashes a plaintext password with bcrypt unless it is already a bcrypt hash.
 * Necessary for Mongoose findByIdAndUpdate calls which bypass pre('save') hooks.
 */
const hashPasswordIfNeeded = async (password) => {
  if (!password || BCRYPT_HASH_REGEX.test(password)) {
    return password;
  }
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(password, salt);
};

module.exports = { BCRYPT_HASH_REGEX, hashPasswordIfNeeded };
