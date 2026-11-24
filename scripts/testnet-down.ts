/** `npm run testnet:down` — stops every process `testnet:up` started (SIGTERM; state and keys are kept). */
import { stopAll, profileName } from "./lib/stack.js";

const stopped = stopAll();
console.log(`testnet:down (${profileName()}): ${stopped.length ? `stopped ${stopped.join(", ")}` : "nothing running"}`);
