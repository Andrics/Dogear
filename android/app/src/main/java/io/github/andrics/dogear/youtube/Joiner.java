package io.github.andrics.dogear.youtube;

import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import java.io.File;
import java.io.FileDescriptor;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;

/** Puts a video and its sound into one file, without changing either. */
final class Joiner {

    private static final int LARGEST = 16 << 20;

    private Joiner() {}

    static void join(List<File> parts, boolean webm, FileDescriptor target, BooleanSupplier cancelled)
        throws IOException {
        int type = webm
            ? MediaMuxer.OutputFormat.MUXER_OUTPUT_WEBM
            : MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4;
        MediaMuxer muxer = new MediaMuxer(target, type);
        List<MediaExtractor> sources = new ArrayList<>();
        try {
            int[] tracks = new int[parts.size()];
            int largest = 1 << 20;
            for (File part : parts) {
                MediaExtractor source = new MediaExtractor();
                sources.add(source);
                source.setDataSource(part.getPath());
                if (source.getTrackCount() == 0) throw new IOException("Nothing in it");
                source.selectTrack(0);
                MediaFormat format = source.getTrackFormat(0);
                if (format.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) {
                    largest = Math.max(largest, format.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE));
                }
                tracks[sources.size() - 1] = muxer.addTrack(format);
            }
            muxer.start();
            copy(sources, tracks, muxer, ByteBuffer.allocateDirect(Math.min(largest, LARGEST)), cancelled);
            muxer.stop();
        } catch (IllegalStateException | IllegalArgumentException e) {
            throw new IOException("The parts can't be put together", e);
        } finally {
            for (MediaExtractor source : sources) source.release();
            muxer.release();
        }
    }

    private static void copy(
        List<MediaExtractor> sources,
        int[] tracks,
        MediaMuxer muxer,
        ByteBuffer buffer,
        BooleanSupplier cancelled
    ) throws IOException {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        // Some sound starts a moment before zero, which a player leaves out. The muxer takes no such
        // time, so then everything starts that much later, and the two stay together.
        long early = 0;
        for (MediaExtractor source : sources) {
            if (source.getSampleTrackIndex() >= 0) early = Math.max(early, -source.getSampleTime());
        }
        long[] written = new long[tracks.length];
        while (true) {
            if (cancelled.getAsBoolean()) throw new Pieces.CancelledException();
            // Whichever is behind goes next, so that the two lie side by side in the file.
            int next = -1;
            for (int i = 0; i < tracks.length; i++) {
                // At the end the time is -1, but a time before zero isn't the end.
                if (sources.get(i).getSampleTrackIndex() < 0) continue;
                long time = sources.get(i).getSampleTime();
                if (next < 0 || time < sources.get(next).getSampleTime()) next = i;
            }
            if (next < 0) break;
            MediaExtractor source = sources.get(next);
            int size = source.readSampleData(buffer, 0);
            if (size < 0) throw new IOException("A part can't be read");
            boolean key = (source.getSampleFlags() & MediaExtractor.SAMPLE_FLAG_SYNC) != 0;
            info.set(0, size, Math.max(0, source.getSampleTime() + early), key ? MediaCodec.BUFFER_FLAG_KEY_FRAME : 0);
            muxer.writeSampleData(tracks[next], buffer, info);
            written[next]++;
            source.advance();
        }
        // Better no file than one without its sound.
        for (long count : written) if (count == 0) throw new IOException("A part has nothing in it");
    }
}
