import type { Metadata } from "next";
import "./globals.css";
import "./case-cover.css";
import "./case-desks.css";
import "./case-board.css";
import "./board-euno.css";
import "./game-notice.css";
export const metadata:Metadata={title:"ZYNAX — The Christmas Gift Case",description:"Follow Euno’s clues, reveal your gift, and plan a Christmas exchange with the CS Society.",icons:{icon:"/assets/euno.png"}};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
