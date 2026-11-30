import { z } from 'zod';

// Extension pages forbid eval, which Zod would otherwise try for its compiled parsers.
z.config({ jitless: true });

export { z };
