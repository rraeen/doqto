import type { ReactNode } from 'react';
import { AppChrome } from '@/components/shell/app-chrome';

export default function Layout({ children }: { children: ReactNode }) {
  return <AppChrome type="facility">{children}</AppChrome>;
}
