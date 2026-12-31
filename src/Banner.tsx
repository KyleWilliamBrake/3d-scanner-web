import "./index.css"
import SearchBar from './SearchBar'

type BannerProps = {
    query: string;
    onQueryChange: (query: string) => void;
    showSearch?: boolean;
    userEmail: string;
    onSignOut: () => void;
};

export default function Banner({ query, onQueryChange, showSearch = true, userEmail, onSignOut }: BannerProps) {
    return (
    <div className='Banner'>
        <a href="/models-and-projects" aria-current={window.location.pathname === '/models-and-projects' ? 'page' : undefined}>Home</a>
            {showSearch && <SearchBar query={query} onQueryChange={onQueryChange} />}
            <div className="BannerAccount">
                <span title={userEmail}>{userEmail}</span>
                <button type="button" onClick={onSignOut}>Sign out</button>
            </div>
    </div>
    )
}