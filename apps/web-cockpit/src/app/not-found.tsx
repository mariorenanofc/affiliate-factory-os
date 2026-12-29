import Link from "next/link";

export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 bg-[var(--background)] text-[var(--foreground)]">
      <div className="max-w-md w-full rounded-2xl border border-[var(--border)] bg-[var(--card)] p-8 text-center space-y-4 shadow-sm">
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-sky-500/10 text-sky-500 font-bold text-lg">
          404
        </div>
        <h1 className="text-xl font-bold tracking-tight">
          Página não encontrada
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          O endereço que você tentou acessar não existe ou foi movido dentro do
          Affiliate Factory OS.
        </p>
        <div className="pt-2">
          <Link
            href="/"
            className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold transition-colors"
          >
            Voltar para o Painel
          </Link>
        </div>
      </div>
    </main>
  );
}
