import type { ReactNode } from "react";
import { Utensils } from "lucide-react";
export function EmptyState({
  children,
  retry,
}: {
  children: ReactNode;
  retry?: () => void;
}) {
  return (
    <div className="empty-state">
      <Utensils size={23} />
      <p>{children}</p>
      {retry && (
        <button className="secondary" onClick={retry}>
          重试
        </button>
      )}
    </div>
  );
}
