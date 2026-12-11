import { redirect } from "next/navigation";

/** A new chat starts at /; only a started chat has a page here, at /chat/<id>. */
export default function ChatPage() {
  redirect("/");
}
