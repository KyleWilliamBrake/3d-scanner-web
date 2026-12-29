import "./index.css"
import SearchBar from './SearchBar'

type BannerProps = {
    query: string;
    onQueryChange: (query: string) => void;
    showSearch?: boolean;
};

export default function Banner({ query, onQueryChange, showSearch = true }: BannerProps) {
    return (
    <div className='Banner'>
        <a href="/models-and-projects" aria-current={window.location.pathname === '/models-and-projects' ? 'page' : undefined}>Home</a>
            {showSearch && <SearchBar query={query} onQueryChange={onQueryChange} />}
    </div>
    )
}