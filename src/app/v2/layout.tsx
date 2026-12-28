import { Archivo } from 'next/font/google'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'

import styles from './v2.module.css'
import './v2-page.css'
import { V2Shell } from './v2-shell'
import { THEME_KEY } from './theme'

const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' })

/** 첫 화면을 그리기 전에 저장해 둔 밝기를 적용한다. */
const themeScript = `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='light'||t==='dark')document.currentScript.parentElement.dataset.theme=t}catch(e){}`

export default function V2Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${styles.v2} ${archivo.variable}`} data-v2-root suppressHydrationWarning>
      <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      <V2Shell>{children}</V2Shell>
    </div>
  )
}
