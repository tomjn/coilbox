import { Navigate, useLocation } from "react-router";

/**
 * `/mapconv` opens Compile. The query and the navigation state go with it, so a
 * link that asks Compile to seed its form still does.
 */
export default function CompileRedirect() {
  const { search, state } = useLocation();
  return <Navigate to={`/mapconv/compile${search}`} state={state} replace />;
}
