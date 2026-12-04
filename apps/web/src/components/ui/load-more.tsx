import { useText } from '@/i18n';
import { commonText } from '@/i18n/common';
import { Button } from './button';

/** Pagination par curseur : « Afficher plus » tant que l'API indique une page suivante. */
export function LoadMore({ hasMore, loading, onLoad }: { hasMore: boolean; loading: boolean; onLoad: () => void }) {
  const t = useText(commonText);
  if (!hasMore) return null;
  return (
    <div className="flex justify-center border-t border-border p-3">
      <Button variant="ghost" size="sm" loading={loading} onClick={onLoad}>
        {t.loadMore}
      </Button>
    </div>
  );
}
