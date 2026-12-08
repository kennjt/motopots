import { supabase } from "../utils/supabase";

const NOTIFICATION_FIELDS =
  "notification_id, order_id, order_no, order_type, customer_name, created_at";

function toNotification(row) {
  return {
    id: `staff-order:${row.notification_id}`,
    databaseId: row.notification_id,
    title: "New customer order",
    message: `Order #${row.order_no} · ${row.order_type}${row.customer_name ? ` · ${row.customer_name}` : ""}`,
    timestamp: row.created_at,
    href: "/staff/orders",
    type: "order",
  };
}

export async function loadStaffNotifications() {
  const [{ data: notifications, error: notificationError }, { data: reads, error: readError }] =
    await Promise.all([
      supabase
        .from("staff_notification")
        .select(NOTIFICATION_FIELDS)
        .order("created_at", { ascending: false })
        .limit(100),
      supabase.from("staff_notification_read").select("notification_id"),
    ]);

  if (notificationError) throw notificationError;
  if (readError) throw readError;

  return {
    notifications: (notifications || []).map(toNotification),
    readIds: (reads || []).map((row) => `staff-order:${row.notification_id}`),
  };
}

export async function markStaffNotificationsRead(notificationIds) {
  if (!notificationIds.length) return;
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  const authUserId = userData.user?.id;
  if (!authUserId) throw new Error("Your staff session could not be verified.");

  const { error } = await supabase.from("staff_notification_read").upsert(
    notificationIds.map((notificationId) => ({
      notification_id: notificationId,
      auth_user_id: authUserId,
    })),
    { onConflict: "notification_id,auth_user_id", ignoreDuplicates: true },
  );
  if (error) throw error;
}

export function subscribeToStaffNotifications(onChange) {
  const channel = supabase
    .channel("staff-order-notifications")
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "staff_notification" },
      onChange,
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}
