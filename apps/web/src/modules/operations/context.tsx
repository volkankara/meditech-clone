import { createContext, useContext } from 'react';
import type { z } from 'zod';
import type { organizationContext, site } from '@portal/contracts';

export type Workplace = z.infer<typeof site>;
export type Organization = z.infer<typeof organizationContext>;
export const workplaceContext = createContext<Workplace | null>(null);
export const useWorkplace = () => useContext(workplaceContext);
