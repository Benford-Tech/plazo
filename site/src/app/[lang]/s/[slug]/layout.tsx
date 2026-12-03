import { Montserrat, Nunito } from "next/font/google";

// « Comparatif » (03/12/2026, « ça n'a rien à voir avec parkingorly.fr »): the faces of parkingorly.fr, Montserrat for the
// titles and Nunito for the text. Not preloaded: a browser fetches them only for the pages of that model.
const montserrat = Montserrat({ subsets: ["latin"], weight: ["600", "700", "800"], variable: "--font-montserrat", display: "swap", preload: false });
const nunito = Nunito({ subsets: ["latin"], weight: ["400", "600", "700"], variable: "--font-nunito", display: "swap", preload: false });

export default function ParkingSiteLayout({ children }: { children: React.ReactNode }) {
  return <div className={`contents ${montserrat.variable} ${nunito.variable}`}>{children}</div>;
}
