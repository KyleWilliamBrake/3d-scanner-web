type SearchBarProps = {
  query: string;
  onQueryChange: (query: string) => void;
};

export default function SearchBar({ query, onQueryChange }: SearchBarProps) {
  return (
    <input
      className="SearchBar"
      type="search"
      placeholder="Search models or descriptions..."
      value={query}
      onChange={(e) => onQueryChange(e.target.value)}
    />
  );
}