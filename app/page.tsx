import UrlForm from "./url-form";

export default function Home() {
  return (
    <main className="shell">
      <section className="hero">
        <p className="eyebrow">SHORTLY</p>
        <h1>Make every link a little shorter.</h1>
        <p className="lede">Create clean, memorable links backed by PostgreSQL and Redis.</p>
        <UrlForm />
      </section>
      <footer>Running entirely in Docker · Next.js · PostgreSQL · Redis</footer>
    </main>
  );
}
