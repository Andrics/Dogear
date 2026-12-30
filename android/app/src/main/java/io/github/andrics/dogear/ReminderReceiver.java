package io.github.andrics.dogear;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Shows the reminder when its alarm goes off, and sets the next one. */
public class ReminderReceiver extends BroadcastReceiver {

    static final String REMIND = "io.github.andrics.dogear.REMIND";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (REMIND.equals(intent.getAction())) Notices.remindIfDue(context);
        // Android forgets alarms when the phone restarts, and keeps the old moment when the clock or
        // the time zone changes. It tells about each of those here too.
        Notices.scheduleReminder(context);
    }
}
