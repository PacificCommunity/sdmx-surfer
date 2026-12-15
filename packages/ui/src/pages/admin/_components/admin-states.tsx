/** The admin lists' placeholder while their first load runs. */
export function AdminShimmer() {
  return (
    <div className="space-y-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="shimmer ghost-border h-24 rounded-[var(--radius-lg)]" />
      ))}
    </div>
  );
}

/** A failed load or a refused admin action, in the route's words. */
export function AdminError({ message }: { message: string }) {
  return (
    <div role="alert" className="mb-4 rounded-[var(--radius-md)] bg-red-50 px-4 py-3 text-sm text-red-700">
      {message}
    </div>
  );
}
