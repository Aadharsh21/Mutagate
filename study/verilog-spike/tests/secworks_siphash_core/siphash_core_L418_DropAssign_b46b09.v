// Generated test. Before the last clock edge, ready must be 1.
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
    tick(3);
    initalize = 1'b1; compress = 1'b1; compression_rounds = 4'b1010; key = 128'b01100100011001110101001001100001000011110010010001101111011011110111001101101111011011010110010101101010011100110110010101110100;
    tick(1);
    reset_n = 1'b1; initalize = 1'b0; finalize = 1'b1; compression_rounds = 4'b0100; key = 128'b01100100011011110111001001100001011011100110010001101111010000010111000001101111011011010110010101110000011100110110010101110101;
    tick(1);
    compress = 1'b0; finalize = 1'b0; long = 1'b1; compression_rounds = 4'b0001; final_rounds = 4'b0001; key = 128'b01110100011011110111011001100001011011100110010001101111100010110111111101111111011011110110010101111110011101110111011101110101;
    tick(1);
    long = 1'b0; compression_rounds = 4'b1111; final_rounds = 4'b1111; key = 128'b01100100011011110111001001100001011011100110010001101111011011010111111101111111011011110110010101111110011101110111011101110101;
    tick(1);
    reset_n = 1'b0; key = 128'b10110111100001001010011111100010011110011011101001100101100111110111001101101111011011010110010101101101011111000110010110011010;
    #4 if (ready !== 1'b1) begin $display("FAIL: ready = %b, expected 1", ready); $fatal(1); end
    $display("PASS"); $finish;
  end
endmodule
