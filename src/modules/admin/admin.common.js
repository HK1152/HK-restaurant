'use strict';

const { authenticate } = require('../../middleware/auth.middleware');
const { authorize } = require('../../middleware/role.middleware');
const { query } = require('../../config/database');

const requireAdmin = [authenticate, authorize('admin', 'super_admin')];

const logAudit = async (req, action, entityType, entityId) => {
  try {
    await query(
      `INSERT INTO audit_logs (actor_id, actor_role, action, entity_type, entity_id, ip_address)
       VALUES ($1::text, $2, $3, $4, $5, $6)`,
      [
        String(req.user?.id || 'admin-super'),
        req.user?.role || 'super_admin',
        action,
        entityType,
        entityId,
        req.ip,
      ]
    );
  } catch (e) {
    // non-critical
  }
};

module.exports = {
  requireAdmin,
  logAudit,
};
