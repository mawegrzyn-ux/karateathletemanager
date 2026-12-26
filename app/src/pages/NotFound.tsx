import { useNavigate } from "react-router-dom";
import { Message } from "../components/ListStatus";

export default function NotFound() {
  const navigate = useNavigate();
  return (
    <div className="flex flex-col p-4">
      <h1 className="text-2xl font-bold tracking-tight">Page not found</h1>
      <Message
        urgent
        action="Go to schedule"
        onAction={() => navigate("/", { replace: true })}
      >
        There's nothing at this address.
      </Message>
    </div>
  );
}
