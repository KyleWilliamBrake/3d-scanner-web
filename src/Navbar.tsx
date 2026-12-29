import './index.css'

export default function Navbar() {
    return (
        <div className="Navbar">
            <ul>
                <li>
                    <a href="/models-and-projects" aria-current={window.location.pathname === '/models-and-projects' ? 'page' : undefined}>Models &amp; Projects</a>
                </li>
                <li>
                    <a href="/trash" aria-current={window.location.pathname === '/trash' ? 'page' : undefined}>Trash</a>
                </li>
                <li>
                    <a href="/scanner" aria-current={window.location.pathname === '/scanner' ? 'page' : undefined}>Bluetooth Scanner</a>
                </li>
            </ul>
        </div>
    )
}