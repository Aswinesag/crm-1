require('dotenv').config();

const mongoose = require('mongoose');
const connectDB = require('../config/database');
const { initializeRegistry } = require('../services/rbacRegistryService');

const run = async () => {
  try {
    await connectDB();
    const summary = await initializeRegistry();
    console.log(`RBAC registry ${summary.version} initialized: ${summary.roles} roles, ${summary.modules} modules, ${summary.actions} actions, ${summary.permissionDecisions} decisions.`);
  } catch (error) {
    console.error(`RBAC registry initialization failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

run();
