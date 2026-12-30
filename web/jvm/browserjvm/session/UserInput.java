package browserjvm.session;

import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

/**
 * System.in of the project, in place of the class with this name in the runtime
 * (see input.ts). It does the same, and also tells the page when the program has
 * to wait for something to be typed. Commands for the recorder come the same way.
 */
final class UserInput extends InputStream {
	/** Where the runtime sends its answers, each with its length before it. It ignores events that it does not know. */
	private static final String CONTROL = "/session/control";
	private static final byte[] WAITING = "{\"event\":\"waiting\"}".getBytes(StandardCharsets.UTF_8);

	private byte[] data = new byte[0];
	private int at;
	private boolean ended;
	private static OutputStream control;

	/** Begins what is not for the program, but for the recorder. Nobody can type it. */
	private static final String COMMAND = "\0debugger\n";

	void push(byte[] more) {
		if (more.length > 0 && more[0] == 0) {
			String text = new String(more, StandardCharsets.UTF_8);
			if (text.startsWith(COMMAND)) {
				Recorder.control(text.substring(COMMAND.length()));
				return;
			}
		}
		append(more);
	}

	private synchronized void append(byte[] more) {
		byte[] all = new byte[data.length - at + more.length];
		System.arraycopy(data, at, all, 0, data.length - at);
		System.arraycopy(more, 0, all, data.length - at, more.length);
		data = all;
		at = 0;
		notifyAll();
	}

	synchronized void begin() {
		ended = false;
	}

	synchronized void clear() {
		data = new byte[0];
		at = 0;
		ended = false;
	}

	synchronized void end() {
		ended = true;
		notifyAll();
	}

	@Override
	public synchronized int read() throws IOException {
		byte[] one = new byte[1];
		return read(one, 0, 1) < 0 ? -1 : one[0] & 0xff;
	}

	@Override
	public synchronized int read(byte[] target, int offset, int length) throws IOException {
		if (offset < 0 || length < 0 || length > target.length - offset) throw new IndexOutOfBoundsException();
		if (length == 0) return 0;
		if (at == data.length && !ended) tell(WAITING);
		while (at == data.length && !ended) {
			try {
				wait();
			} catch (InterruptedException e) {
				Thread.currentThread().interrupt();
				throw new InterruptedIOException("stopped");
			}
		}
		if (at == data.length) return -1;
		int count = Math.min(length, data.length - at);
		System.arraycopy(data, at, target, offset, count);
		at += count;
		return count;
	}

	@Override
	public synchronized int available() {
		return data.length - at;
	}

	/** In one piece, so that nothing gets between. What was printed before it is there first. */
	static synchronized void tell(byte[] event) {
		System.out.flush();
		System.err.flush();
		try {
			if (control == null) control = new FileOutputStream(CONTROL);
			control.write(ByteBuffer.allocate(4 + event.length).putInt(event.length).put(event).array());
		} catch (IOException e) {
			// The program can still be given something, only nobody is told.
		}
	}
}
