'use strict';

const cron = require('node-cron');
const logger = require('../config/logger');
const { query } = require('../config/database');
const settlementService = require('../modules/commission/settlement.service');

// Run every Sunday at 23:59 (11:59 PM)
const scheduleSettlements = () => {
  cron.schedule('59 23 * * 0', async () => {
    logger.info('Starting weekly settlement cron job...');
    try {
      const workshopsResult = await query(`
        SELECT id FROM workshops
        WHERE approval_status = 'approved' AND deleted_at IS NULL AND is_active = true
      `);

      let successCount = 0;
      let errorCount = 0;

      for (const row of workshopsResult.rows) {
        try {
          await settlementService.generateSettlementBatch(row.id, 'cron-system');
          successCount++;
        } catch (err) {
          // It's possible there were no un-settled commissions, which throws a 400 AppError.
          if (err.statusCode === 400 && err.message === 'No unsettled transactions found for this workshop.') {
            // Ignore - nothing to settle
          } else {
            logger.error(`Failed to generate settlement for workshop ${row.id}: ${err.message}`);
            errorCount++;
          }
        }
      }

      logger.info(`Weekly settlement cron job completed. Success: ${successCount}, Errors: ${errorCount}`);
    } catch (err) {
      logger.error(`Settlement cron job failed: ${err.message}`);
    }
  });

  logger.info('Settlement cron job scheduled (Runs every Sunday at 11:59 PM).');
};

module.exports = {
  scheduleSettlements
};
