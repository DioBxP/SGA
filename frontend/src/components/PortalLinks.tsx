import { Link } from 'react-router-dom';
import { ArrowRight, type LucideIcon } from 'lucide-react';

interface PortalLink {
  to: string;
  label: string;
  icon: LucideIcon;
}

export default function PortalLinks({ items }: { items: PortalLink[] }) {
  return (
    <ul className="divide-y divide-slate-200">
      {items.map(({ to, label, icon: Icon }) => (
        <li key={to}>
          <Link to={to} className="group -mx-2 flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-uleam-50/70 hover:text-uleam-800">
            <Icon className="h-5 w-5 shrink-0 text-uleam-600" aria-hidden="true" />
            <span className="flex-1">{label}</span>
            <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-uleam-700" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
