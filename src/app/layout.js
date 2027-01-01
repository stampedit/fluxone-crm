import { Inter } from 'next/font/google'
import './globals.css'
import DeviceProvider from '@/components/DeviceProvider'
import ThemeProvider from '@/components/ThemeProvider'
import DataErrorBanner from '@/components/DataErrorBanner'

const inter = Inter({ subsets: ['latin'] })

export const metadata = {
  title: 'FluxOne',
  description: 'Find leads, contact prospects, follow up, close contracts and track sales performance',
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className={inter.className} suppressHydrationWarning>
        <script
          dangerouslySetInnerHTML={{
            __html: `typeof window !== 'undefined' && (function(){var w=window.innerWidth;var d=w<768?'mobile':w<1024?'tablet':'desktop';if(document.body)document.body.dataset.device=d;var m=localStorage.getItem('fluxone-theme')||'system';var dark=m==='dark'||(m==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=dark?'dark':'light';document.documentElement.dataset.themeMode=m;})()`
          }}
        />
        <ThemeProvider><DeviceProvider>{children}</DeviceProvider></ThemeProvider>
        <DataErrorBanner />
      </body>
    </html>
  )
}
