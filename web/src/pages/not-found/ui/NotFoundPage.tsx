import { paths } from '@shared/config';
import { EmptyState } from '@shared/ui';
import { Compass } from 'lucide-react';
import { useNavigate } from 'react-router';

export function NotFoundPage() {
  const navigate = useNavigate();
  return (
    <EmptyState
      className="min-h-[60vh]"
      icon={Compass}
      title="Bu sayfa yok"
      message="Adres yanlış yazılmış ya da sayfa kaldırılmış olabilir."
      action={{ label: 'Ana sayfaya dön', onClick: () => void navigate(paths.home) }}
    />
  );
}
