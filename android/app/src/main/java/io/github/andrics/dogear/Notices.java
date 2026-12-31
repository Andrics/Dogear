package io.github.andrics.dogear;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The study reminder and the news of a newer version. What the page asked for is kept here, since
 * the page is mostly closed when the moment comes.
 */
final class Notices {

    static final String REMINDER = "reminder";
    static final String UPDATE = "update";
    /** Says which notification opened the app. */
    static final String OPENED_BY = "io.github.andrics.dogear.OPENED_BY";

    private static final int UPDATE_JOB = 1;

    private Notices() {}

    private static SharedPreferences saved(Context context) {
        return context.getSharedPreferences("notifications", Context.MODE_PRIVATE);
    }

    private static JSONObject plan(Context context) {
        try {
            return new JSONObject(saved(context).getString("plan", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    static void follow(Context context, String plan) {
        saved(context).edit().putString("plan", plan).apply();
        scheduleReminder(context);
        scheduleUpdates(context);
    }

    private static PendingIntent alarm(Context context, int number) {
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(ReminderReceiver.REMIND);
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        return PendingIntent.getBroadcast(context, number, intent, flags);
    }

    /**
     * Sets the next reminder. An alarm to the minute needs a permission meant for alarm clocks, so
     * this sets two others: one comes within ten minutes, but not while the phone is in a deep
     * sleep, and the other wakes it, but may take up to an hour. The first to come replaces both.
     */
    static void scheduleReminder(Context context) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent soon = alarm(context, 1);
        PendingIntent asleep = alarm(context, 2);
        alarms.cancel(soon);
        alarms.cancel(asleep);
        ZonedDateTime next = nextReminder(plan(context).optJSONObject(REMINDER), ZonedDateTime.now());
        if (next == null) return;
        long at = next.toInstant().toEpochMilli();
        alarms.setWindow(AlarmManager.RTC_WAKEUP, at, TimeUnit.MINUTES.toMillis(10), soon);
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, asleep);
    }

    private static ZonedDateTime nextReminder(JSONObject reminder, ZonedDateTime now) {
        LocalTime time = timeOf(reminder);
        if (time == null) return null;
        for (int i = 0; i <= 7; i++) {
            LocalDate day = now.toLocalDate().plusDays(i);
            ZonedDateTime at = day.atTime(time).atZone(ZoneId.systemDefault());
            if (at.isAfter(now) && isOn(reminder, day)) return at;
        }
        return null;
    }

    private static LocalTime timeOf(JSONObject reminder) {
        String time = reminder == null ? "" : reminder.optString("time");
        return time.matches("([01]\\d|2[0-3]):[0-5]\\d") ? LocalTime.parse(time) : null;
    }

    private static boolean isOn(JSONObject reminder, LocalDate day) {
        JSONArray days = reminder.optJSONArray("days");
        // The page counts from Sunday as 0.
        int wanted = day.getDayOfWeek().getValue() % 7;
        for (int i = 0; days != null && i < days.length(); i++) {
            if (days.optInt(i, -1) == wanted) return true;
        }
        return false;
    }

    /** Shows the reminder, unless it came too late or there was study today. */
    static void remindIfDue(Context context) {
        JSONObject plan = plan(context);
        JSONObject reminder = plan.optJSONObject(REMINDER);
        LocalTime time = timeOf(reminder);
        LocalDate today = LocalDate.now();
        if (time == null || !isOn(reminder, today) || LocalTime.now().isBefore(time)) return;
        if (plan.optString("studied").equals(today.toString())) return;
        remind(context);
    }

    static boolean remind(Context context) {
        JSONObject reminder = plan(context).optJSONObject(REMINDER);
        String text = reminder == null ? "" : reminder.optString("text");
        return show(context, REMINDER, text.isEmpty() ? "Time to study" : text, "Open Dogear and read a little.");
    }

    private static void scheduleUpdates(Context context) {
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (!plan(context).optBoolean("updates")) {
            jobs.cancel(UPDATE_JOB);
        } else if (jobs.getPendingJob(UPDATE_JOB) == null) {
            jobs.schedule(
                new JobInfo.Builder(UPDATE_JOB, new ComponentName(context, UpdateJob.class))
                    .setPeriodic(TimeUnit.DAYS.toMillis(1))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPersisted(true)
                    .build()
            );
        }
    }

    /** Tells about a newer version, once, unless the page already did. */
    static void announce(Context context, String version) {
        JSONObject plan = plan(context);
        if (!plan.optBoolean("updates") || plan.optString("seen").equals(version)) return;
        if (saved(context).getString("announced", "").equals(version)) return;
        String title = "Dogear " + version + " is out";
        if (show(context, UPDATE, title, "See what's new, and update in Settings.")) {
            saved(context).edit().putString("announced", version).apply();
        }
    }

    /** Remembers which version is being installed, since Dogear closes before that is done. */
    static void expect(Context context, String version) {
        saved(context).edit().putString("expected", version).commit();
    }

    /** Offers a way back after an update, which leaves Dogear closed. */
    static void welcomeBack(Context context) {
        String version = Releases.current(context);
        if (!saved(context).getString("expected", "").equals(version)) return;
        saved(context).edit().remove("expected").apply();
        show(context, UPDATE, "Dogear is now version " + version, "Tap to open it again.");
    }

    static boolean allowed(Context context) {
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    private static boolean show(Context context, String kind, String title, String text) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        boolean reminder = kind.equals(REMINDER);
        manager.createNotificationChannel(
            new NotificationChannel(
                kind,
                reminder ? "Study reminder" : "New versions",
                reminder ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_DEFAULT
            )
        );
        boolean silenced = manager.getNotificationChannel(kind).getImportance() == NotificationManager.IMPORTANCE_NONE;
        if (silenced || !allowed(context)) return false;
        Intent open = new Intent(context, MainActivity.class)
            .setAction(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra(OPENED_BY, kind);
        int number = reminder ? 1 : 2;
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        manager.notify(
            number,
            new NotificationCompat.Builder(context, kind)
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(context.getColor(R.color.ic_launcher_background))
                .setContentTitle(title)
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(PendingIntent.getActivity(context, number, open, flags))
                .build()
        );
        return true;
    }
}
