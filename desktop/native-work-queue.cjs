'use strict';

// Bound native subprocess fan-out and queued work. FIFO avoids starvation;
// each slot is released even after spawn failures or process timeouts.
function createNativeWorkQueue(maxActive = 2, maxWaiting = 32) {
  if (!Number.isSafeInteger(maxActive) || maxActive < 1 ||
      !Number.isSafeInteger(maxWaiting) || maxWaiting < 0) {
    throw new TypeError('Invalid native queue limits.');
  }
  let active = 0;
  const waiting = [];
  function drain() {
    while (active < maxActive && waiting.length) {
      const item = waiting.shift();
      active++;
      Promise.resolve().then(item.work).then(
        value => { active--; drain(); item.resolve(value); },
        error => { active--; drain(); item.reject(error); }
      );
    }
  }
  return function enqueue(work) {
    if (typeof work !== 'function') return Promise.reject(new TypeError('Native work must be a function.'));
    if (active >= maxActive && waiting.length >= maxWaiting) {
      return Promise.reject(new Error('Native PDF engine is busy. Retry after the current operations finish.'));
    }
    return new Promise((resolve, reject) => {
      waiting.push({work, resolve, reject});
      drain();
    });
  };
}
module.exports = { createNativeWorkQueue };
