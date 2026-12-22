import { createApp } from './app.js';
import { isDefaultPin } from './auth.js';
import { startPolling } from './tflStatus.js';
import * as tflArrivals from './tflArrivals.js';
import * as tapoSchedule from './tapoSchedule.js';
import * as roomStatus from './roomStatus.js';
import * as store from './store.js';

const PORT = Number(process.env.PORT ?? 4000);

const app = createApp();
app.listen(PORT, () => {
  console.log(`SignageMadeEasy hub listening on :${PORT}`);
  if (isDefaultPin()) {
    console.warn('WARNING: the control app is still using the default PIN. Set SIGNAGE_PIN (see hub/README.md) so other people on your network cannot log in.');
  }
});

// Started here (the real process entrypoint), not inside createApp() — createApp()
// can be constructed more than once (e.g. by a future test suite) and this interval
// should only ever run once per actual hub process.
startPolling();

// Which stations are "needed" changes as library items are added/removed, so this
// is recomputed fresh on every poll tick rather than once at startup — see
// tflArrivals.ts's startPolling for why this is a callback instead of a direct
// store.ts import (circular-import avoidance: store.ts already imports tflArrivals.ts).
tflArrivals.startPolling(() =>
  store.listLibrary()
    .filter((item) => item.type === 'tfl-arrivals')
    .flatMap((item) => item.tflStations ?? [])
    .map((station) => station.stopPointId),
);

// No circular-import concern here (unlike tflArrivals above) — tapoSchedule.ts only
// ever calls INTO store.ts, store.ts never needs to call back into it.
tapoSchedule.startPolling();

// Callbacks rather than a direct import, for the same circular-import reason as
// tflArrivals above: store.ts already imports roomStatus.ts.
roomStatus.startPolling({ getUrl: store.getIvvyFeedUrl, onFetched: store.recordSeenSpaces });
