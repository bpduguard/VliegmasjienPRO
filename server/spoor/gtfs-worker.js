// Builds the Belgian timetable index off the main thread: the flight tracker's
// event loop keeps running, and the build gets a small, capped heap (see
// buildIndexInWorker in gtfs.js) so a Raspberry Pi's memory isn't eaten by
// garbage from streaming 100 MB of CSV.
import { parentPort, workerData } from 'node:worker_threads';
import { buildIndex } from './gtfs.js';

buildIndex(workerData.zipFile, workerData.dates)
  .then((index) => parentPort.postMessage({ index }))
  .catch((e) => parentPort.postMessage({ error: e?.message || String(e) }));
