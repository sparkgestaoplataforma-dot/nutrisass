import { NavLink, Outlet } from 'react-router-dom';
import { HugeiconsIcon } from '@hugeicons/react';
import { Building03Icon, DashboardSquareIcon, Logout01Icon, Package01Icon } from '@hugeicons/core-free-icons';
import { useOperador, useSairDoPainel } from '../hooks/useSessaoOperador';
import styles from './BackofficeLayout.module.scss';

const itensMenu = [
  { to: '/backoffice/clinicas', label: 'Clínicas', icon: Building03Icon },
  { to: '/backoffice/catalogo', label: 'Catálogo', icon: Package01Icon },
  { to: '/backoffice/dashboard', label: 'Dashboard', icon: DashboardSquareIcon },
];

export function BackofficeLayout() {
  const operador = useOperador();
  const sair = useSairDoPainel();

  return (
    <div className={styles.layout}>
      <aside className={styles.sidebar}>
        <p className={styles.titulo}>Painel da plataforma</p>

        <nav className={styles.nav} aria-label="Menu do painel">
          {itensMenu.map(({ to, label, icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) => `${styles.navItem} ${isActive ? styles.active : ''}`}
            >
              <HugeiconsIcon icon={icon} size={18} strokeWidth={2} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className={styles.operador}>
          <p className={styles.operadorNome} title={operador?.email}>
            {operador?.nome}
          </p>
          <button type="button" className={styles.navItem} onClick={sair}>
            <HugeiconsIcon icon={Logout01Icon} size={18} strokeWidth={2} />
            <span>Sair</span>
          </button>
        </div>
      </aside>

      <main className={styles.content}>
        <Outlet />
      </main>
    </div>
  );
}
