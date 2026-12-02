import type { ReactNode } from 'react';
import type { Role } from '@portal/contracts';
import { useActor } from './api';
import { Empty } from './ui';

export function RoleView({ allow, children }: { allow: (role: Role) => boolean; children: ReactNode }) {
  const actor = useActor();
  return allow(actor.role) ? (
    <>{children}</>
  ) : (
    <section className="panel">
      <Empty title="Bu bölüme erişim yetkiniz yok">
        Hesabınıza açık bölümleri ana menüde görebilirsiniz.
      </Empty>
    </section>
  );
}
