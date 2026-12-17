export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-navy-950 px-4 py-10">
      <div className="mb-8 text-center">
        <h1 className="text-4xl font-bold text-white">
          Nexa <span className="text-brand-100">Tuckshop</span>
        </h1>
        <p className="mt-2 text-slate-300">Sales, stock and money for your shop</p>
      </div>
      <div className="w-full max-w-md">{children}</div>
      <p className="mt-10 text-sm text-slate-400">© Infinity Nexa Business &amp; IT Services (Pvt) Ltd</p>
    </div>
  );
}
