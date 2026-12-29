import {beforeEach,afterEach,vi} from 'vitest';

// Recommendation fixtures need a known open period, including on Friday.
beforeEach(()=>{vi.setSystemTime(new Date(2026,11,29,16))});
afterEach(()=>vi.useRealTimers());
