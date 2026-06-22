'use strict';

if (process.env.NODE_ENV !== 'production') {
  require('dotenv').config();
}

const app = require('./app');
const { testConnection } = require('./config/database');
const userService = require('./modules/user/user.service');
const settlementCron = require('./cron/settlement.cron');

const PORT = process.env.PORT;
const ACCOUNT_PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;

process.on('uncaughtException', (err) => {
  console.error('UNCAUGHT EXCEPTION:', err);
});                                           

process.on('unhandledRejection', (err) => {
  console.error('UNHANDLED REJECTION:', err);
});

const startServer = async () => {
  try {
    console.log("Starting server...");
    console.log("ENV PORT:", process.env.PORT);

    if (!PORT) {
      throw new Error("❌ PORT not found");
    }

    await testConnection();
    console.log("Database connected...");

    // Periodic cleanup for soft-deleted accounts past recovery window.
    const runDeletedAccountPurge = async () => {
      try {
        const purgedCount = await userService.purgeDeletedAccounts();
        if (purgedCount > 0) {
          console.log(`Purged ${purgedCount} permanently deleted user account(s).`);
        }
      } catch (purgeErr) {
        console.error('Failed to purge expired deleted accounts:', purgeErr.message);
      }
    };

    await runDeletedAccountPurge();
    setInterval(runDeletedAccountPurge, ACCOUNT_PURGE_INTERVAL_MS);

    // Start background cron jobs       
    settlementCron.scheduleSettlements();   

    app.get('/', (req, res) => res.send('OK'));

    app.get('/health', (req, res) => {
      res.status(200).json({ status: 'OK' });
    });
                                               
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 Server running on port ${PORT}`);
    });

  } catch (err) {
    console.error('Failed to start server:', err);
  }
};

startServer(); 