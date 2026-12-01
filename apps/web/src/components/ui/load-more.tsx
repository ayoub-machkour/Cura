import { Button } from './button';

/** Pagination par curseur : « Afficher plus » tant que l'API indique une page suivante. */
export function LoadMore({ hasMore, loading, onLoad }: { hasMore: boolean; loading: boolean; onLoad: () => void }) {
  if (!hasMore) return null;
  return (
    <div className="flex justify-center border-t border-border p-3">
      <Button variant="ghost" size="sm" loading={loading} onClick={onLoad}>
        Afficher plus
      </Button>
    </div>
  );
}
