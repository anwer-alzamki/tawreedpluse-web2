import { ProfileView } from "@/features/profile/profile-view";

export const metadata = { title: "My profile" };

/** Every signed-in staff member can manage their own profile (no permission gate). */
export default function Page() {
  return <ProfileView />;
}
