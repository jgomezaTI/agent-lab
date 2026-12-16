export function EmptyState() {
  return (
    <div>
      <span aria-hidden="true">
        <Icon name="inbox" />
      </span>
      <p>Aún no hay registros.</p>
      <button type="button">Nuevo registro</button>
    </div>
  );
}
