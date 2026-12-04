import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { SignupForm } from "../../components/signup-form";
import { AuthLayout } from "./auth-layout";
import { loginWithGoogle } from "./auth";
import { registerAccount } from "./signup";

export function SignupPage() {
  const navigate = useNavigate();
  const queries = useQueryClient();
  return (
    <AuthLayout>
      <SignupForm
        onPassword={async (values) => {
          const to = await registerAccount(values, queries);
          await navigate({ to });
        }}
        onGoogle={() => loginWithGoogle()}
      />
    </AuthLayout>
  );
}
