// Generated test. Before the last clock edge, siphash_word must be 00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000.
`default_nettype wire
module kill_tb;
  reg clk = 0;
  reg reset_n;
  reg initalize;
  reg compress;
  reg finalize;
  reg long;
  reg [3:0] compression_rounds;
  reg [3:0] final_rounds;
  reg [127:0] key;
  reg [63:0] mi;
  wire ready;
  wire [127:0] siphash_word;
  wire siphash_word_valid;
  siphash_core dut(.clk(clk), .reset_n(reset_n), .initalize(initalize), .compress(compress), .finalize(finalize), .long(long), .compression_rounds(compression_rounds), .final_rounds(final_rounds), .key(key), .mi(mi), .ready(ready), .siphash_word(siphash_word), .siphash_word_valid(siphash_word_valid));
  task tick(input integer n); repeat (n) begin #5 clk = 1; #5 clk = 0; end endtask
  initial begin
    reset_n = 1'b0; initalize = 1'b0; compress = 1'b0; finalize = 1'b0; long = 1'b0; compression_rounds = 4'b0000; final_rounds = 4'b0000; key = 128'b00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000; mi = 64'b0000000000000000000000000000000000000000000000000000000000000000;
    tick(1);
    #4 if (siphash_word !== 128'b00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000) begin $display("FAIL: siphash_word = %b, expected 00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000", siphash_word); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
