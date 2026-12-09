// Bundle entry for the MAIN-world interceptor. All logic lives in networkInterceptorCore.js
// so it can be unit-tested against a jsdom window; installing twice is a no-op.
import { installNetworkInterceptor } from './networkInterceptorCore.js';

installNetworkInterceptor(window);
