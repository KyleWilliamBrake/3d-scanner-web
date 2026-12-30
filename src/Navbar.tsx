import './index.css'

export default function Navbar({ activePath }: { activePath: string }) {
    return (
        <div className="Navbar">
            <ul>
                <li>
                    <a href="/models-and-projects" aria-current={activePath === '/models-and-projects' ? 'page' : undefined}>Models &amp; Projects</a>
                </li>
                <li>
                    <a href="/trash" aria-current={activePath === '/trash' ? 'page' : undefined}>Trash</a>
                </li>
                <li>
                    <a href="/scanner" aria-current={activePath === '/scanner' ? 'page' : undefined}>Bluetooth Scanner</a>
                </li>
            </ul>
        </div>
    )
}