package io.github.andrics.dogear;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.function.IntConsumer;

/**
 * Gives a newer version to Android itself, which tells how it went. Opening the file with the
 * phone's own installer would be simpler, but on a real phone its screen stayed on "Installing"
 * without an end, and Dogear couldn't see that.
 */
final class Installation {

    /** What Android answers with, to this app only. */
    static final String RESULT = "io.github.andrics.dogear.INSTALLATION";

    private Installation() {}

    /** Starts over each time, so nothing that got stuck before is in the way. Tells its number before Android answers. */
    static void start(Context context, File apk, IntConsumer started) throws IOException {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) {
            try {
                installer.abandonSession(old.getSessionId());
            } catch (RuntimeException e) {
                // It ended in the meantime.
            }
        }
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
            PackageInstaller.SessionParams.MODE_FULL_INSTALL
        );
        params.setAppPackageName(context.getPackageName());
        params.setSize(apk.length());
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (
                InputStream in = new FileInputStream(apk);
                OutputStream out = session.openWrite("dogear", 0, apk.length())
            ) {
                byte[] piece = new byte[65536];
                for (int n = in.read(piece); n != -1; n = in.read(piece)) out.write(piece, 0, n);
                session.fsync(out);
            }
            Intent answer = new Intent(RESULT).setPackage(context.getPackageName());
            // Android fills in the result, so it has to be allowed to change this.
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            started.accept(id);
            session.commit(PendingIntent.getBroadcast(context, id, answer, flags).getIntentSender());
        } catch (IOException | RuntimeException e) {
            installer.abandonSession(id);
            throw e;
        }
    }
}
