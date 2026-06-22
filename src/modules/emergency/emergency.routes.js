'use strict';

const router = require('express').Router();
const ctrl = require('./emergency.controller');
const { validate } = require('../../middleware/validate.middleware');
const v = require('./emergency.validation');

router.get('/workshops/search', validate(v.searchEmergencySchema, 'query'), ctrl.search);
router.get('/workshops/nearby', validate(v.searchEmergencySchema, 'query'), ctrl.search);

module.exports = router;
