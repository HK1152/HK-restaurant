'use strict';

const BOOKING_STATUS = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'In progreess',
  WORK_COMPLETED: 'Work Complate',
  PAYMENT_PENDING: 'Payment Pending',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

// Valid transitions: from -> [to...]             
const VALID_TRANSITIONS = {
  [BOOKING_STATUS.PENDING]: [BOOKING_STATUS.ACCEPTED, BOOKING_STATUS.CANCELLED],
  [BOOKING_STATUS.ACCEPTED]: [BOOKING_STATUS.IN_PROGRESS, BOOKING_STATUS.CANCELLED],
  [BOOKING_STATUS.IN_PROGRESS]: [BOOKING_STATUS.WORK_COMPLETED],
  [BOOKING_STATUS.WORK_COMPLETED]: [BOOKING_STATUS.PAYMENT_PENDING],
  [BOOKING_STATUS.PAYMENT_PENDING]: [BOOKING_STATUS.DELIVERED],
  [BOOKING_STATUS.DELIVERED]: [],
  [BOOKING_STATUS.CANCELLED]: [],
};

const isValidTransition = (from, to) => {
  if (from === to) return true;
  return VALID_TRANSITIONS[from]?.includes(to) || false;
};

module.exports = { BOOKING_STATUS, VALID_TRANSITIONS, isValidTransition };
