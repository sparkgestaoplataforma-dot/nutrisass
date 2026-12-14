import { NavLink } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  DashboardSquareIcon,
  CalendarIcon,
  UserGroupIcon,
  TestTubeIcon,
  BarChartIcon,
  SettingsIcon,
  Cancel01Icon,
  AppleIcon,
  ArrowDataTransferHorizontalIcon,
} from '@hugeicons/core-free-icons';
import { useAuthStore } from '@/stores/authStore';
import { useTrocarClinica } from '@/hooks/useAuth';
import { rotuloPerfil } from '@/utils/perfil';
import styles from './Sidebar.module.scss';

const navItems = [
  { to: '/dashboard', label: 'Início', icon: DashboardSquareIcon },
  { to: '/agenda', label: 'Agenda', icon: CalendarIcon },
  { to: '/pacientes', label: 'Pacientes', icon: UserGroupIcon },
  { to: '/exames', label: 'Exames', icon: TestTubeIcon },
  { to: '/alimentos', label: 'Alimentos', icon: AppleIcon },
  { to: '/relatorios', label: 'Relatórios', icon: BarChartIcon },
  { to: '/configuracoes', label: 'Configurações', icon: SettingsIcon },
];

function getInitials(str: string): string {
  return str
    .split(/[@.\s]/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0])
    .join('')
    .toUpperCase();
}

interface SidebarProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export function Sidebar({ isOpen = false, onClose }: SidebarProps) {
  const user = useAuthStore((s) => s.user);
  const clinicaNome = useAuthStore((s) => s.clinicaNome);
  const { mutate: trocarClinica, isPending: trocandoClinica } = useTrocarClinica();

  return (
    <aside className={`${styles.sidebar} ${isOpen ? styles.sidebarOpen : ''}`}>
      {/* Logo + botão fechar (mobile) */}
      <div className={styles.logo}>
        <div className={styles.logoIcon}>N</div>
        <span className={styles.logoText}>NutriSaaS</span>

        <button
          className={styles.closeBtn}
          onClick={onClose}
          aria-label="Fechar menu"
        >
          <HugeiconsIcon icon={Cancel01Icon} size={18} strokeWidth={2} />
        </button>
      </div>

      {/* Navigation */}
      <nav className={styles.nav}>
        <p className={styles.navLabel}>Menu</p>
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/dashboard'}
            className={({ isActive }) =>
              `${styles.navItem} ${isActive ? styles.active : ''}`
            }
          >
            <HugeiconsIcon icon={item.icon} size={18} strokeWidth={2} />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      {/* Clínica ativa + retorno à seleção (mantém a autenticação) */}
      <div className={styles.clinicaSection}>
        <p className={styles.navLabel}>Clínica ativa</p>
        {clinicaNome && (
          <p className={styles.clinicaNome} title={clinicaNome}>
            {clinicaNome}
          </p>
        )}
        <button
          type="button"
          className={styles.navItem}
          onClick={() => {
            onClose?.();
            trocarClinica();
          }}
          disabled={trocandoClinica}
        >
          <HugeiconsIcon icon={ArrowDataTransferHorizontalIcon} size={18} strokeWidth={2} />
          <span>{trocandoClinica ? 'Trocando...' : 'Trocar clínica'}</span>
        </button>
      </div>

      {/* User footer */}
      {user && (
        <div className={styles.userSection}>
          <div className={styles.userAvatar}>
            {getInitials(user.email)}
          </div>
          <div className={styles.userInfo}>
            <p className={styles.userName}>{user.email.split('@')[0]}</p>
            <p className={styles.userRole}>{rotuloPerfil(user.perfil)}</p>
          </div>
        </div>
      )}
    </aside>
  );
}
