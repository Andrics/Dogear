package io.github.andrics.dogear;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Lets the page say which notifications it wants, and hear which one was tapped. */
@CapacitorPlugin(
    name = "Notifications",
    permissions = @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
)
public class NotificationsPlugin extends Plugin {

    private volatile String clicked;

    @Override
    public void load() {
        Intent intent = getActivity().getIntent();
        // Opening the app from the list of recent apps gives it the same intent again.
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) follow(intent);
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        if (follow(intent)) notifyListeners("click", new JSObject());
    }

    private boolean follow(Intent intent) {
        String kind = intent.getStringExtra(Notices.OPENED_BY);
        if (kind == null) return false;
        clicked = kind;
        return true;
    }

    @PluginMethod
    public void clicked(PluginCall call) {
        JSObject answer = new JSObject();
        if (clicked != null) answer.put("kind", clicked);
        clicked = null;
        call.resolve(answer);
    }

    @PluginMethod
    public void set(PluginCall call) {
        Notices.follow(getContext(), call.getData().toString());
        call.resolve();
    }

    @PluginMethod
    public void example(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("shown", Notices.remind(getContext()));
        call.resolve(answer);
    }

    @PluginMethod
    public void allowed(PluginCall call) {
        JSObject answer = new JSObject();
        answer.put("allowed", Notices.allowed(getContext()));
        call.resolve(answer);
    }

    /** Asks the person, if Android still lets an app ask. */
    @PluginMethod
    public void allow(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || Notices.allowed(getContext())) allowed(call);
        else requestPermissionForAlias("notifications", call, "answered");
    }

    @PermissionCallback
    private void answered(PluginCall call) {
        allowed(call);
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        getActivity().startActivity(
            new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(
                Settings.EXTRA_APP_PACKAGE,
                getContext().getPackageName()
            )
        );
        call.resolve();
    }
}
