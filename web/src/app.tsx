import { Footer, Header } from "./components/header.tsx";
import { useRoute } from "./lib/router.ts";
import { Convert } from "./pages/convert/convert.tsx";
import { Home } from "./pages/home/home.tsx";
import { Ledger } from "./pages/ledger/ledger.tsx";
import { TicketPage } from "./pages/ledger/ticket.tsx";

export function App() {
  const route = useRoute();
  return (
    <>
      <Header page={route.page} />
      <main>
        {route.page === "home" && <Home />}
        {route.page === "convert" && <Convert />}
        {route.page === "ledger" && <Ledger />}
        {route.page === "ticket" && (
          <TicketPage key={`${route.desk}/${route.label}`} desk={route.desk} label={route.label} />
        )}
      </main>
      <Footer />
    </>
  );
}
