import type { Metadata } from "next";

import { ForgotPasswordView } from "./_components/forgot-password-view";

export const metadata: Metadata = {
  title: "Mot de passe oublié - HomeCycl'Home",
};

export default function MotDePasseOubliePage() {
  return <ForgotPasswordView />;
}
