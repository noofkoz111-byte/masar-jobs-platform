import 'express-session';
import type { UserRole } from './types.js';

declare module 'express-session' {
  interface SessionData {
    user?: { id: string; role: UserRole };
    csrfToken?: string;
  }
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: { id: string; role: UserRole };
  }
}
