import { z } from 'zod';
import turkish from 'zod/v4/locales/tr.js';

z.config(turkish());

export * from './common';
export * from './hr';
export * from './documents';
export * from './workspace';
export * from './hr-registers';
export * from './document-registers';
export * from './operations';
export * from './flows';
