const router = require('express').Router();
const ctrl = require('../controllers/jobController');
const { optionalAuth } = require('../middleware/auth');

// Public routes
router.get('/', optionalAuth, ctrl.getJobs);
router.get('/:id', optionalAuth, ctrl.getJobById);

module.exports = router;
