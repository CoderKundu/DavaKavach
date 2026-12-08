import { notFound } from "next/navigation";
import StoreCounter from "../../store-counter";

export default async function StoreEntry({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{64}$/.test(token)) notFound();
  return <StoreCounter operatorToken={token} />;
}
