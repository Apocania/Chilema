export function PriceText({
  fen,
  from = false,
}: {
  fen: number;
  from?: boolean;
}) {
  const [yuan, cents] = (fen / 100).toFixed(2).split(".");
  return (
    <strong className="price-text">
      <small>¥</small>
      {yuan}
      {cents !== "00" && <small>.{cents}</small>}
      {from && <small> 起</small>}
    </strong>
  );
}
