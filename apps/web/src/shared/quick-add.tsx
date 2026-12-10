import { useNavigate } from 'react-router-dom';
import { CalendarClock, ClipboardCheck, FilePlus2, Plus, UserRoundPlus } from 'lucide-react';
import { managesDocs, managesHr } from '@portal/contracts';
import { useActor } from './api';
import { Menu } from './ui';

export function QuickAdd({ close }: { close?: () => void }) {
  const user = useActor(),
    go = useNavigate();
  function visit(path: string) {
    close?.();
    go(path);
  }
  const options = [
    { name: 'Ramak kala bildir', icon: ClipboardCheck, action: () => visit('/isg') },
    ...(managesHr(user.role)
      ? [{ name: 'Personel ekle', icon: UserRoundPlus, action: () => visit('/personel?yeni=1') }]
      : []),
    ...(managesHr(user.role) || user.employeeId
      ? [{ name: 'İzin talebi oluştur', icon: CalendarClock, action: () => visit('/izinler?yeni=1') }]
      : []),
    ...(managesDocs(user.role)
      ? [{ name: 'Doküman yükle', icon: FilePlus2, action: () => visit('/dokumanlar?yeni=1') }]
      : []),
  ];
  return options.length ? (
    <Menu
      trigger={
        <button className="rail-page rail-create" type="button">
          <Plus size={18} />
          Yeni işlem
        </button>
      }
      items={options}
    />
  ) : null;
}
