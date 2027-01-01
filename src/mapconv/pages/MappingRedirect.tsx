import { Navigate } from "react-router";

/** `/mapconv` opens Projects. It is where the Mapping tools breadcrumb leads. */
export default function MappingRedirect() {
  return <Navigate to="/mapconv/projects" replace />;
}
