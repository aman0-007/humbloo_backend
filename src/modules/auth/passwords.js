const bcrypt = require('bcryptjs');

const ROUNDS = 12;
// Compared against when an account does not exist, so response time does not reveal it.
let dummyHashPromise = null;
const getDummyHash = () => (dummyHashPromise ||= bcrypt.hash('no-such-account', ROUNDS));

const hashPassword = (password) => bcrypt.hash(password, ROUNDS);
const verifyPassword = async (password, hash) => bcrypt.compare(password, hash || (await getDummyHash()));

module.exports = { hashPassword, verifyPassword };
