/* eslint-disable require-jsdoc */
"use strict";

// External AI is disabled for all callers, including scheduled jobs.
// Keep this entry point inert so an older caller cannot transmit user data.
async function classifyExpenseWithOpenAI() {
  return null;
}

module.exports = {classifyExpenseWithOpenAI};
